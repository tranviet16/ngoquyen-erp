---
title: "Debate on the bank payment write plan: drop the global lock, fix the audit premise"
date: 2026-12-09
summary: "Three candidate plans judged by kongming; kept the architecture, fixed two code-disproved errors in phase 6, applied owner answers on dual entry channels and compensating audit"
---

# Debate on the bank payment write plan: drop the global lock, fix the audit premise

﻿## What happened

Ran `ak-plan --debate` on the existing plan for writing supplier bank payments to the material ledger from the reconciliation report (`plans/261208-0804-hop-tep-ai-ghi-thanh-toan-ngan-hang/`). One shared evidence packet, three independent candidate plans (minimal, ledger integrity, operator workflow), then kongming judged them against the current plan.

The debate found two errors in phase 6 that the earlier red team had introduced and that the code disproves:
- A global advisory lock around the batch write. `docs/code-standards.md:297–304` requires per-supplier `lockSuppliers` and says not to add global locks. Same UNC means same supplier, and the partial unique index on live links is the final guard, so the global lock is removed.
- The audit design assumed that wrapping writes in `bypassAudit` and writing `tx.auditLog.create` inside the transaction would leave no audit for a failed batch. `lib/prisma.ts` audits every single-row `create`/`update` on a separate connection regardless of `bypassAudit`, so the premise was false.

## Decision

Kept the architecture: separate link table, two mapping tables, 25-row cap, plan built outside the transaction, writes through `LedgerService.create`.

Owner answers (09/12):
- Both channels stay open. The report can write "after ERP data date" rows after the cutover (one group confirmation), and the team may still enter payments by hand. Duplicates are caught by the preview block (same supplier, same amount, ±10 days, unused rows only) and by a new "suspected duplicate of batch #N" flag in the reverse view.
- A failed batch gets one compensating `write_rolled_back` audit row via `writeAuditLog`; `lib/prisma.ts` stays unchanged.

Adopted from the candidates:
- `loadCutoff` ignores bank-linked rows, so writing never moves the ERP data date.
- Pre-cutover UNCs get their own collapsed view section.
- The batch list is also shown on `/hop-tep-ai`.
- The block ignores rows already used by another UNC.
- The override list equals the exact set `refreezeSignedPeriodsFrom` will refreeze.
- A null cutover rejects the batch.
- `entityId` is passed before parse, with no `status` set.
- Revalidate the supplier page.
- Labour-ledger warning.
- `sideEffects` stored on the batch.
- Two batch labels.
- The UNC key module normalises on its own, with fixed-value tests.
- Read-only dry run on the real file before the phase 6 PR.

Rejected:
- adding columns to `ledger_transactions`;
- changing `lib/prisma.ts`;
- a reconciliation-round guard;
- removing monthly periods on undo;
- a pair-key mapping table;
- owner-uploaded files only;
- a second-tier link match.

## Next steps

Plan validated (`ak plan validate` OK). Effort 10.25d (phase 3 → 2d, phase 5 → 1.75d). Waiting for the owner to choose: implement wave 1 (phases 1–3) with `/ak-cook`, run a fresh red team on the revised plan, or revise.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
