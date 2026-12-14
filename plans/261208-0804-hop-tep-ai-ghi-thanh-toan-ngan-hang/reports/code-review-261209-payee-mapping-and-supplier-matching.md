# Code review: payee mapping and supplier-first matching (phases 1–3)

Date: 2026-12-09. Branch `feat/hop-tep-ai-ghi-thanh-toan-ngan-hang`, uncommitted change set (31 modified files and 16 new
files under `app/`, `lib/`, `prisma/` and `test/`; about 830 lines added and 240 removed in tracked files, plus about
1,680 lines in new files).

## Scope

- Reader: `bank-ledger-layout.ts`, `bank-ledger-parse.ts`, `bank-reconcile-types.ts`.
- Mappings:
  - `mapping-service.ts` and `payee-normalize.ts`;
  - the four new actions in `bank-reconcile-actions.ts`;
  - the migration `20261209100000_hop_tep_ai_bank_payee_mappings` and the `schema.prisma` models.
- Matcher: `payable-scope.ts`, `reconcile-match.ts`, `reconcile-combo-passes.ts`, `reconcile-work.ts`,
  `reconcile-hints.ts`, `reconcile-context.ts`, `reconcile-data.ts`, and `rule-service.ts` (`computePreview`).
- View and export: `reconcile-view*.ts`, `reconcile-explain.ts`, `reconcile-export-sheets.ts`,
  `bank-reconcile-{report,summary,tables}.tsx`, `bank-mapping-{section,panel,saved}.tsx`.
- Tests and fixtures: the new unit tests, `bank-ledger-fixture.ts`, `bank-reconcile-world.ts`, and the mapping and page
  integration tests. I read the integration tests but did not run them.

How I checked: I read the whole diff and every new file. I also read `lib/prisma.ts` (audit extension),
`description-rules.ts` (`inferProject`), `pair-scope.ts` (`getMaterialCutoverDate`) and `inbox-action-support.ts`.

I ran one probe outside the repo. It runs the pure matcher with tsx against the working tree. There was no DB
connection; the database URL pointed at an unused placeholder port. The script is at
`C:\Users\tranv\AppData\Local\Temp\claude\s\614611327791\scratchpad\probe-narrow.mts`.

## Confirmed defects

### 1. Important: a code mapping that agrees with one of a rule's main projects narrows the candidates, so "Đã ghi sổ" becomes "Chưa ghi nhận"

`lib/hop-tep-ai/bank-reconcile/payable-scope.ts:42-45`

```ts
if (ruleMain.includes(codeProject)) {
  const related = sorted([...ruleMain, ...ruleRelated].filter((id) => id !== codeProject));
  return { ...base, candidates: [codeProject], related, projectSource: "both", projectConflict: false };
}
```

Rules can have up to 5 projects, and a new project in the rule form starts as a main project (`related: false`). So
rules with several main projects are the normal case. With such a rule, once the owner maps the object code to one of
them, the other main projects become "cùng họ" (related). A related project is only reachable in the cross-project
pass, which allows ±3 days.

**Failure scenario.** The setup:
- rule mains: [EAST, SOUTH];
- UNC: 20,000,000 on 02/03;
- ERP `thanh_toan`: the same amount in SOUTH on 08/03.

The probe output, unchanged:

```
no mapping       {"status":"recorded","candidates":[1,3],"related":[],"erp":[1],"reverse":[]}
code -> EAST     {"status":"missing","candidates":[1],"related":[3],"erp":null,"reverse":[[1]]}
```

- **What breaks.** Saving one code mapping flips a recorded UNC to "Chưa ghi nhận". The ERP row then shows up under
  "ERP có, sổ ngân hàng không có".
- **Acceptance criterion broken.** Phase 3 requires "0 UNC chuyển từ «Đã ghi sổ» sang «Chưa ghi nhận» vì có gán". The
  unit tests miss this because the fixture rules each have one main project.
- **Wave 2 risk.** Phase 6 writes only "Chưa ghi nhận" rows that have exactly one project. This row qualifies (one
  project, EAST), so it could be written a second time. Phase 6 blocks the write only if the payee is mapped to the same
  supplier and the "cùng NCC ±10 ngày" check ignores the project.

**Fix.**
- When `codeProject ∈ ruleMain`, keep `candidates = ruleMain` with `projectSource: "both"`.
- Carry the code's project separately for display and for the phase 6 write target, for example a
  `codeProjectId`/`primaryProjectId` field on `PartyScope` and `PayableResult`. Do not shrink the match candidates.
- Add a unit test: a two-main-project rule, a round amount, a 4–10 day gap in the other main project. Assert that the
  status is the same with and without the code mapping.

### 2. Minor: the "matched another supplier's row" flag says the mapped supplier had no matching row, even when it had one

`lib/hop-tep-ai/bank-reconcile/reconcile-explain.ts:26` and `reconcile-match.ts:69-92`

The own-supplier preference applies per window, as the plan says: at each window, own-supplier rows first, then any
supplier. So a different supplier's row on the same day wins over the mapped supplier's row 2 days away. The flag text
still says "NCC đã gán không có dòng nào khớp".

Probe: UNC mapped to supplier 1. Ledger rows: supplier 2 on the same day, supplier 1 two days later, same amount and
project. Result:

```
own-supplier 2d vs other same-day: [{"row":12,"erp":[10],"sup":2,"other":true}] reverse [[11]]
```

Supplier 1's own row is then listed under "ERP có, sổ ngân hàng không có", which reads like a cash payment. Nothing is
written twice (the UNC stays recorded), but the flag and the reverse list point the owner the wrong way.

Fix: change the text to "không có dòng của NCC đã gán trong cùng khoảng ngày". Changing the order instead (own supplier
across every same-project window before any other supplier) would change a plan decision, so it is the owner's call.

### 3. Minor: the confirm card and the proposal still call the whole-book file "Sổ chi tiết một tài khoản"

`lib/hop-tep-ai/excel-proposal.ts:46` and `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-ledger-confirm.tsx:38`
still use `BANK_BOOK_KIND_LABELS[bookKind]`.

For the new export (account_detail, `wholeBook = true`), the list summary and the confirm card say "Sổ chi tiết một
tài khoản". The report header says "Sổ chi tiết tài khoản (mọi tài khoản ngân hàng)". The owner could conclude they
exported the wrong file.

Fix: call `bookLabelOf(layout)` in `bankLedgerProposal`. For the confirm card, either add `wholeBook` to the
`bankLedger` proposal object or derive it from the title the same way the layout does.

### 4. Minor: a real supplier name is used as a bank payee in the new test data

- `test/helpers/bank-reconcile-world.ts:29`: the payee is the same real supplier name the test world already uses for `s1`.
- `test/integration/hop-tep-ai-bank-mapping.integration.test.ts:151,153` uses the same name.

This is a real supplier. `lib/import/adapters/du-an-dt-hd-tt/workbook-inputs.ts:8` lists it among the
suppliers, and the cutover smoke test maps it. The name already appears in the test world (`s1`,
since commit `6e407f0`), so the repo does not expose it for the first time. But the plan forbids real supplier or payee
names, and this change adds new uses of it as a payee.

Fix: give the payee and the "same name" test a synthetic name. Either seed an extra supplier such as `NCC #9 Mẫu` and
use it as the matching payee, or rename `s1` in the test world (a wider clean-up).

### 5. Minor: one assertion in the non-owner authorization test passes even without the owner check

`test/integration/hop-tep-ai-bank-mapping.integration.test.ts:204` calls `deleteBankObjectCodeMapping(id, 1)`. The test
never creates a code mapping, so id 1 does not exist. The call fails with "Gán không còn" whether or not the owner guard
is there.

I checked the guard itself by reading the code, and it is present. The test just does not prove it.

Fix: as the owner, create a code mapping first, then delete its real id as STAFF/OUTSIDER, and assert it is still live.

### 6. Minor: the architecture doc is now out of date

`docs/system-architecture.md:326` still says:
- the reverse direction exists only for `bank_all`;
- only the "Sổ tiền gửi" and "Sổ chi tiết TK…" titles are recognised.

It also does not mention the two mapping tables, the mapping service and its lock, or the before-cutover split. Update
it in this PR or in the phase 4 release.

### 7. Minor (nit): `normalizeDesc` runs once per rule tried

`payable-scope.ts:52` calls `ruleMatches(r, normalizeDesc(desc))` inside `find`. The old `inferProject` normalized once
per payable. The cost is payables × rules × 2 runs per file in the rule preview. It is cheap at today's sizes (156 UNC).

Fix: compute `const d = normalizeDesc(desc)` once before `find`.

### 8. Minor (nit): small differences between the Excel and the page

The data in each sheet matches the page table it mirrors, with the same rows and the same flag and reason texts.
Remaining differences:
- **Supplier header.** For files without a payee column, the Excel header on "Đã ghi sổ" is "NCC (dòng ERP)"
  (`reconcile-export-sheets.ts:116`). The page shows "NCC" (`bank-reconcile-tables.tsx:168`).
- **Cutover error.** `cutoverError` shows only as a page warning. The Excel just leaves out the "Trước mốc" column, with
  no reason given.
- **Page-only counts.** "UNC chưa có NCC" and "UNC chưa rõ công trình" appear only on the page.
- **Out-of-scope rows.** Rows that the owner's out-of-scope rule removes although the payee is mapped to a supplier
  (`scopeConflict`) are a to-do on the page. The Excel never has an out-of-scope sheet (this was already so), so they
  do not reach the Excel.

## Speculative concerns (not shown failing)

1. **The `wholeBook` test is any digit in the title.** `bank-ledger-layout.ts:120` treats a title such as
   "Sổ chi tiết tài khoản năm 2026" or "… tháng 12" as a single-account book. The reverse direction then turns off with
   only the general note. The real title has no digits today. A tighter rule would be: an account number right after
   the title, for example `^\s*[:\-]?\s*\d{3,}`.
2. **A new hard failure on refund and reversal rows.** `bank-ledger-parse.ts:232` throws `LEDGER_TOO_LARGE` once more
   than 500 TK 331 refund or reversal rows are kept. Files with that many used to read. The error message mentions rows,
   columns and payments, not refunds. Consider capping the list and keeping the counts, or naming the cap in the message.
3. **`newerFileOf` matches on `bookKind` only** (`reconcile-data.ts:46`). A whole-book "Sổ chi tiết tài khoản" file and
   a single-account "Sổ chi tiết TK 1121" file share `account_detail`. So the banner can call one the newer version of
   the other.
4. **Code mappings also apply to files without a payee column.** `resolveParties` uses any `objectCode`. If a
   `bank_all` export carries "331xx:CODE" in its account column, a saved code mapping changes its projects. On that page
   the "Mã" column and the mapping panel are hidden (`hasPayee = false`), so the owner cannot see why.
5. **Audit rows of a failed batch.** If a mapping batch fails part-way, the audit rows already written stay (this is
   how `lib/prisma.ts` works). In this service I found no real way for a batch to fail part-way:
   - every limit is checked before writing;
   - every writer takes the same advisory lock;
   - no code hard-deletes suppliers or projects.

   So I am noting this only; nothing needs fixing now.
6. **A supplier deleted during a save.** Someone can soft-delete a supplier between the "still live" check and the
   commit, because suppliers are not locked here. The mapping then points to a deleted supplier, which the report
   labels "(đã xóa)". Low impact.

## Checked and found sound

- **Authorization.** All four new actions run `toItemId` → `requireReleasedModuleRequest("hop-tep-ai", read/module)` →
  `requireAiOwner` → service, inside `runInboxAction`. The "use server" file still exports only async functions. The
  export route checks `isAiOwner` before building the report.
- **Transaction, lock and audit.**
  - The advisory lock is the first statement in each transaction, and the existing-row reads run after it.
  - Every write is a single-row `create`/`update`, and delete is an `update` of `deletedAt`, so the extension audits
    each one with the old and new values. The audit user is the owner, set by `withUserContext`.
  - The extension reads the old values outside the transaction. Those values are still correct here, because
    duplicate keys are merged first (one write per row per batch) and every writer serialises on the lock.
  - The partial unique indexes are the last line of defence.
- **Input limits.**
  - Batches hold 1–100 entries.
  - Raw lengths: payee ≤ 400, code ≤ 200, note ≤ 200.
  - After normalising, the payee label and key are ≤ 120 and the code is ≤ 60. These are measured in UTF-16 units, which
    is at least `char_length`, so the DB CHECKs never fail.
  - Ids are integers up to 2^31−1.
  - The DB CHECKs mirror the outcome/target pairing and the lengths.
- **RSC/client boundary.** The only server → client import is the `BankMappingPanel` component, in
  `bank-mapping-section.tsx`. Constants and helpers (`NOT_SUPPLIER`, `payeeEntryOf`) are imported client → client
  only. `projectOption` is local to the server component, and the props are plain serializable data. No server
  component imports `bank-rule-form` or `bank-mapping-*` values.
- **Scope precedence matches the plan.** The order is: owner out-of-scope rule (with `scopeConflict`) → not a supplier
  → utility unless the payee is mapped to a supplier → code/rule project → in scope (mapped supplier or the usual "trả
  NCC" wording) → unclassified. With no party, `scopeOf` matches `inferProject` line by line.
- **No change for empty mappings.**
  - Numeric or plain TK cells give no payee and no object code, so `parties` is empty.
  - The own-supplier sub-pass then skips every row.
  - The N:1 pools collapse to `[cands]`, and the 1:N sort is stable because every key compares equal.
  - The 6 digests agree.
- **Rule preview.** It uses `loadReconcileBase` once, then `loadReconcileContext` per file. Its token includes the
  per-file results, so a mapping saved between preview and save gives "CHANGED".
- **Other test data.** The new fixtures use synthetic names (`Người nhận A`, `CT.A`, `NCC #3`), apart from finding 4.

## Plan follow-ups

- Phases 1–3 look implemented as specified, apart from finding 1.
- The phase 3 check on the dev copy ("0 UNC Đã ghi sổ → Chưa ghi nhận vì có gán") should be rerun after the fix. It
  will fail on the real data whenever a code is mapped to one main project of a multi-project rule.
- The phase 1 real-file check (outside the repo) and the < 2 s page time cannot be verified here.

## Recommended order

1. Fix finding 1 and add the regression test.
2. Fix finding 5, so the authorization test actually tests the guard.
3. Fix findings 2, 3 and 4 (text, labels, synthetic names).
4. Fix findings 6 and 7.

## Xử lý (09/12/2026)

| Phát hiện | Xử lý |
|---|---|
| 1. Mã đồng ý một công trình chính của quy tắc nhiều công trình làm dòng rời "Đã ghi sổ" | Sửa `payable-scope.ts`: ứng viên giữ mọi công trình chính của quy tắc, `related` giữ như quy tắc. Test hồi quy (quy tắc hai công trình chính, số tròn, lệch 6 ngày) đỏ trên code cũ, xanh sau khi sửa. Phase 6 lấy công trình ghi từ mã đã gán (thứ tự đã có trong phase 6). Ghi điều chỉnh vào phase 3. |
| 2. Câu cờ "NCC đã gán không có dòng nào khớp" sai khi dòng của NCC đã gán ở bước sau | Đổi câu thành "khớp dòng của X, không phải NCC đã gán — kiểm". Không đổi thứ tự khớp (quyết định của kế hoạch). Hướng dẫn nói rõ ưu tiên theo từng bước. |
| 3. Thẻ xác nhận và tóm tắt nhận diện gọi sổ phủ mọi tài khoản là "một tài khoản" | Đề xuất lưu thêm `wholeBook` (tùy chọn, đề xuất cũ vẫn hợp lệ); tóm tắt và thẻ dùng `bookLabelOf`. |
| 4. Tên NCC thật làm tên người nhận trong fixture mới | Fixture người nhận dùng NCC giả `TWIN_SUPPLIER`; test tự tạo NCC đó. Tên NCC của thế giới test cũ (có từ trước) không đổi. |
| 5. Kiểm quyền xóa gán mã luôn qua | Test tạo gán mã thật rồi xóa bằng STAFF / OUTSIDER; kiểm gán vẫn sống. |
| 6. `docs/system-architecture.md` cũ | Cập nhật: mẫu sổ mới, `wholeBook`, bản đọc, bảng gán, ngữ cảnh chung, thứ tự phạm vi / công trình, mục trước mốc. |
| 7. `normalizeDesc` lặp theo quy tắc | Chuẩn hóa một lần mỗi dòng. |
| 8. Khác biệt Excel / trang | Tiêu đề cột "NCC" như trang khi tệp không có người nhận; lỗi mốc chuyển đổi ghi ở tiêu đề sheet Tổng hợp. Số đếm chỉ trên trang và việc Excel không có sheet ngoài phạm vi giữ như trước. |
| Lo ngại 2 (trần dòng hoàn tiền / đảo) | Thông báo quá trần nêu thêm "500 dòng hoàn tiền / đảo TK 331". |
| Lo ngại 1, 3, 4, 5, 6 | Không đổi: (1) chữ số trong tiêu đề làm tắt chiều ngược — hướng an toàn, tệp thật không có số; (3) liên kết "tệp mới hơn" chỉ là gợi ý; (4) gán mã áp cho `bank_all` có mã vẫn hiện câu "công trình theo mã đối tượng"; (5)(6) không có đường kích hoạt thực tế. |

Kiểm lại sau khi sửa: `tsc` sạch; eslint sạch; unit 2658 qua (một lần chạy có một lỗi chập chờn không lặp lại ở ba lần sau); integration bốn bộ test sổ ngân hàng 31 qua trên Postgres tạm; `risk:verify` qua.
