---
title: Debate plan for bank-ledger reconciliation in Hop tep AI
date: 2026-12-07
summary: Three candidates merged into a 5-phase read-only reconciliation plan; red team caught a TCVN3 check that would reject every real file
---

# Debate plan for bank-ledger reconciliation in Hop tep AI

## What happened
Planned the Hộp tệp AI bank-ledger reconciliation in debate mode. Three independent planners worked from one evidence packet (one-off production reconciliation on 2026-12-07: 94 matched, 25 unrecorded, 5 after the ERP cutoff, 9 ERP-only). The synthesis is a read-only report on the inbox item page, five phases, about 7.5 days: TCVN3 reader, pure matcher port, migration and inbox wiring, report page with owner-edited rules, Excel export and release.

## What the red team caught
28 findings merged to 15, all accepted. The ones that would have shipped broken:
- The planned "leftover TCVN3 character" check counted á, ô, ê as errors. These are TCVN3 source codes and also correct Unicode output, so every real ledger would have been rejected. A residue is now a Latin-1 character that is not a Vietnamese letter. Checked on both real files: raw titles contain residue, decoded text has none.
- The guard that keeps bank data away from the AI was keyed on `proposal.docType`. `classifyDocument` only sees rows with no proposal, so the guard could never fire, and its planned test would pass without it.
- "Sổ chi tiết TK" is the generic per-account title and has no account number. The payment channel is now taken per row from the voucher prefix (UNC means bank, PC means cash).
- Priority levels with same-level union could not encode the prototype if-chain, and matching on accent-stripped text made "tiên thanh" match "tiền thanh toán". Rules are now an ordered first-match list matched on accented text.
- Projects marked completed or paused would have dropped out of the rules, because "active" in this repo means `status = active`.

## Decisions
- Owner chose an owner-edited rules table in the DB, and the supplier ledger only (team payments through TK 331 are recorded there).
- Owner delegated the extras. Claude chose Excel export and rejected writing ledger rows from the report, because the file has no supplier or TT/HĐ. Per-row decision memory is deferred.

## Next steps
Implement with /ak-cook on plans/261207-0237-hop-tep-ai-doi-chieu-chi-ngan-hang/plan.md on a feature branch from main. The parity check needs the read-only production ERP snapshot from 07/12 that is still in the session scratchpad; if it is gone, ask the owner before reading production again.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
