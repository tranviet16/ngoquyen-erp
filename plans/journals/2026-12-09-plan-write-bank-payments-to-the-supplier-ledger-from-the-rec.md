---
title: "Plan: write bank payments to the supplier ledger from the reconciliation report"
date: 2026-12-09
summary: "Seven-phase, two-release plan to write post-cutover UNCs as supplier payments; red team adjudicated, owner limited writes to after 26/10"
---

# Plan: write bank payments to the supplier ledger from the reconciliation report

﻿## What happened

Planned the next step of the AI file box bank reconciliation: write supplier payments straight from the report. The accountant can now export a "Sổ chi tiết tài khoản" ledger that carries the payee ("Ông bà") and an object code after TK 331, so each UNC can be tied to a supplier and a project. Plan: `plans/261208-0804-hop-tep-ai-ghi-thanh-toan-ngan-hang/` (7 phases, ~10 days, two releases: read-only first, then batch write and undo).

A four-lens red team (security, failure modes, assumptions, scope) produced 35 raw findings, 15 after dedup. A production read-only check by the planner added the most important one: 129 of 156 UNCs predate the 26/10 material ledger cutover, whose pair balances come from the team's lifetime totals and are signed. Writing those UNCs could reduce supplier debt twice.

## Decision

- Owner (09/12): apply all findings; write only UNCs after the cutover (earlier ones stay view + Excel); the new ledger covers all of TK 112, so the reverse view ("ERP has it, bank does not") turns on for it.
- The matcher prefers same-supplier ledger rows but falls back to the old behaviour with a flag, so an existing payment under another supplier is never pushed into "Chưa ghi nhận".
- Hard blocks (not tick boxes) for payment-round lines, same supplier and amount within ±10 days, another supplier on the same project within ±3 days, and reversal/refund entries.
- Write plan and token built outside the transaction; inside, only per-row re-checks under the supplier lock, batch cap 25, lock hold to be measured on the dev copy.
- Audit written inside the transaction (`bypassAudit` + `tx.auditLog.create`); the side writes of `LedgerService.create` (new monthly periods, posted slips, refreeze) need their own audit rows.
- Batches are listed globally and undone by id, so discarding a source file never strands an undo.
- No changes to `period-lock.ts` or `material-ledger-service.ts`; reuse `lockedKindOf`.

## Next steps

- Owner chooses: implement with /ak-cook, or revise.
- Open risk: UNCs after the ERP data cutoff ("Sau ngày dữ liệu ERP") are not writable; count them at release 1 acceptance and ask the owner before phase 6.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
