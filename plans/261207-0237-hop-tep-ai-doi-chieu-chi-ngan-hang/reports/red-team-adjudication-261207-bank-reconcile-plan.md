# Red team adjudication — bank-ledger reconciliation plan (2026-12-07)

Three reviewers (Security Adversary, Assumption Destroyer, Failure Mode Analyst; Fact Checker + Contract Verifier) returned 28 findings. After merging duplicates there are 15. All 15 carry `file:line` evidence and are accepted; 7 are accepted with a modified fix, and the rejected parts are noted per finding. Reviewer reports: `red-team-security-adversary-…`, `red-team-assumption-destroyer-…`, `red-team-failure-mode-analyst-…` in this folder.

Extra checks run by the controller on the real files (scratchpad, not committed):
- The bank ledger's title row 2 is "Sổ tiền gửi Ngân hàng"; the cash book's is "Sổ chi tiết TK" with **no account number** in rows 1–5, so the account cannot be read from the title.
- Every TK 331 row in the bank ledger has Số CT "UNC"; the cash book uses PT/PC. The "Số dư" column holds a running balance on every row.
- Of 154 TK 331 rows, 45 hit more than one prototype branch, all of them "trường mn trại chuối" + "trại chuối" (two also with "hiệu bộ"). One row outside the supplier wording names a project.

| # | Finding (reviewers) | Severity | Disposition | Applied to |
|---|---|---|---|---|
| 1 | Leftover-character check flags correct Vietnamese (á, ô, ê are TCVN3 source codes), so every real ledger is rejected; table has 74 entries, not 67 (Sec 1, FM 1, AD 8) | Critical | Accept | P1, P3 |
| 2 | Encoding tried TCVN3-first mislabels Unicode files; "Sổ chi tiết TK" is the generic per-account title, not "cash" (AD 3, AD 8, FM 2) | High | Accept, modified: the title has no account number, so the channel is taken per row from Số CT (UNC → bank, PC → cash); reverse view only for "Sổ tiền gửi Ngân hàng" | P1, P2, P4 |
| 3 | AI-read block keyed on `proposal.docType`, a state `classifyDocument` never sees; the test passes without the guard (Sec 2, FM 3, AD 9) | High | Accept | P3 |
| 4 | Full-workbook read walks the declared range on the request thread; stored extraction has no size limits and its update is audited in full (Sec 3, Sec 4, FM 10, AD 10) | High | Accept | P1, P3 |
| 5 | Priority levels with same-level union cannot encode the prototype's if-chain; diacritic-stripped substrings make "tiên thanh" match "tiền thanh toán" (AD 1, AD 2) | High | Accept, modified: ordered first-match rules (any-of phrases, all-of, exclude) and matching on lowercase text that keeps diacritics. The real file shows levels would have worked today, but ordered rules port the chain exactly | P2, P3, P4 |
| 6 | "Active" means `status = active`, so completed/paused projects drop out of rules and create false "missing" and reverse rows (FM 4, AD 7) | High | Accept | P2, P3 |
| 7 | Scope wording list fails silently into "Ngoài phạm vi"; the plan broadened the prototype's regex (AD 4, AD 2, FM 9a) | Medium | Accept, modified: code wording = prototype's `trả tiền (…)`; a project rule also brings a row into scope; everything else goes to a visible "Chi TK 331 chưa xếp loại" group, never a collapsed total. Contract-number branch moves to a rule | P2, P4 |
| 8 | `CONFIRMABLE` derives from `DOC_TYPES` (a PDF confirmed as `bank_ledger` slips through); untyped detect-message map; self-link; `handoffHref` change redundant (Sec 5, AD 9, FM contracts) | Medium | Accept | P3, P4 |
| 9 | Discard keeps `handoffKind` and extraction; "newer file" banner fires for discarded/monthly files; no re-read after parser fixes; total mismatch is a dead end (Sec 6, FM 5, FM 6) | Medium | Accept, modified: banner only for a live file of the same kind that covers this period; discard clears extraction; owner action "Đọc lại tệp"; mismatch error lists declared vs parsed and skipped rows; guide says export year-to-date. Rejected: pinning items past the 200-item history | P3, P4 |
| 10 | Cutoff = global max payment date; one future-dated typo wipes out "Sau ngày dữ liệu ERP" (FM 7) | Medium | Accept, modified: max over dates ≤ today, passed into the pure matcher as a parameter, shown in the header with each project's latest entry date. Rejected: per-project cutoff (it would hide a team that never enters payments) | P2, P3, P4 |
| 11 | Link table with composite key is not audited; rule + links not written atomically (FM 8) | Medium | Accept | P3 |
| 12 | Parity harness on dev 5434 cannot reproduce the production run (codes differ; cutoff, tie order and reverse window differ) (AD 5, FM 9) | Medium | Accept, modified: run on the read-only production snapshot exported on 07/12 (still in the scratchpad); same cutoff, ERP rows sorted by (date, id) for both, same reverse window; reverse list in the diff | P2 |
| 13 | Per-project raw gap flags almost every project (cash-paid teams, other Chủ thể, after-cutoff UNCs) (AD 6) | Medium | Accept: drop it | P2, P4 |
| 14 | A doctored export passes "kiểm tổng khớp" because the total check compares the file with itself (Sec 7) | Medium | Accept, modified: also check opening + Thu − Chi = closing and the running balance; show the closing balance; badge reads "đọc đủ dòng"; show the uploader | P1, P4 |
| 15 | Rule preview enforced only in the browser and only for the open file; 2-character out-of-scope phrases (Sec 8) | Medium | Accept | P3, P4 |

Open question raised by a reviewer (to the owner, not a finding): are 331 payments to đội thi công recorded in the labour ledger (`ledgerType = labor`)? The loader reads `material` only.
