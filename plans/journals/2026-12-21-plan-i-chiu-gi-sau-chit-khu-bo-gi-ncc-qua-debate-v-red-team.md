---
title: Plan đối chiếu giá sau chiết khấu báo giá NCC qua debate và red-team
date: 2026-12-21
summary: "Debate plan for quote net-price verification in the AI inbox; red-team found BigInt crash paths, a forgeable VAT-suggestion source and a double-discount regression, all fixed in the plan"
---

# Plan đối chiếu giá sau chiết khấu báo giá NCC qua debate và red-team

## What happened

The owner uploaded three Ngôi Sao Việt quote slips (inbox files #11/#12/#13). The slips print unit price, %CK and the after-discount total, and say "đã bao gồm VAT" without a rate. Giá ghi was blank on every line. Root cause (proven): `computedQuotePrice` returns null while the VAT rate is empty, and the slip gives no rate. The pre-VAT formula itself was already correct.

Planned in debate mode: shared evidence packet, three independent candidates (minimal diff, exact BigInt with a 27-case matrix, kongming on UX and failure modes), then synthesis. Plan: `plans/261221-0932-hop-tep-ai-quote-net-price-verify/` (3 phases, 8h, one PR).

## What the red team caught

Three hostile reviewers checked the plan against the code. They raised 17 findings, 10 after dedupe, and all were applied (two in part):

- The "usable number" guard sat only in `quoteLineCheck`. The gross-amount warning and the amount-basis button reached `scaled()` without it:
  - SL `0,0000001` scales to 0, so BigInt divides by zero.
  - A 22-digit price gives `toFixed` = "1e+21", and BigInt throws.
  - With no route `error.tsx`, `global-error.tsx` would replace the whole app, every time that file is opened.
- The VAT suggestion trusted a free-text note:
  - Staff can forge the note on the manual quote page.
  - Editing a price there keeps the old note.
  - `updatedAt` is not usable as a signal, because date corrections also bump it.
  - Fix: require the quote id to appear in the inbox file's `handoff.quoteIds`, and recompute the price from the note against the stored `unitPrice`.
- Quotes whose only amount column ("Thành tiền") is already after discount would have been discounted twice (75.000 instead of 83.333), which is a regression from today. Fix: also test G against SL × ĐG × (1 − CK).
- The `lastVat` query had no DB-level test; the planned production psql check could not run and broke the no-probe rule; local checks named pnpm while CI and Docker run `npm ci`.

## Decisions

- Matching is exact BigInt: `2·|qty·price·(100−d) − 100·printed| ≤ max(200, 100·qty)`. Float fails at the threshold (1681.0000000000002).
- Validation: an 8% suggestion for quotes effective after 31/12/2026 (end of NQ 204/2025 reduction, per secondary sources) is text-only, with no one-click button.
- Real data verified read-only:
  - All 52 file #4 quotes for supplier 102 carry "đã gồm VAT 8%".
  - Every one of them matches its note-recomputed price.
  - `handoffKind = "price_quotes"`.
  - So files #11–#13 will be offered "8% (tệp #4)".
- Fixture from file #11 (18 lines, expected 8% prices) saved in the plan's reports folder, so implementation never touches production.

## Side finding

Files #12/#13 looked stuck in "extracting". The worker had finished at 16:07, but results are only ingested while the owner has the inbox list page open (5 s poll in `syncInboxJobs`). This is not a bug.

## Next steps

`/ak-cook plans/261221-0932-hop-tep-ai-quote-net-price-verify/plan.md`. The dev DB (5434) is on an old schema, so it needs a backup and `prisma migrate deploy` before the manual UI check.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
