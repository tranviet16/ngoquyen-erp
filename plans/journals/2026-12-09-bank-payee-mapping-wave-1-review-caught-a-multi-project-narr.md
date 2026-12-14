---
title: "Bank payee mapping wave 1: review caught a multi-project narrowing bug"
date: 2026-12-09
summary: Phases 1–3 view-only payee/code mapping and supplier-first matching; review-proven fix keeps rule projects when a code agrees
---

# Bank payee mapping wave 1: review caught a multi-project narrowing bug

## What happened

Wave 1 of the "write bank payments from the reconciliation report" plan (phases 1–3) is implemented on `feat/hop-tep-ai-ghi-thanh-toan-ngan-hang`. It is view-only: nothing writes to the supplier ledger yet.

- **Reader:** it now reads the accounting "Sổ chi tiết tài khoản" export:
  - payee ("Ông bà") and the object code after TK 331;
  - refunds and reversals as counter entries;
  - `wholeBook` for a file covering every bank account;
  - parser version 2.
- **Mapping tables:**
  - two owner-kept tables (payee → supplier / not a supplier; object code → project / no project);
  - an additive migration with CHECKs and partial unique indexes on live rows;
  - an advisory lock on writes, update-in-place on re-save, soft delete, and audit through the existing Prisma extension.
- **Matcher:**
  - tries the mapped supplier's ledger lines first at each step, then falls back to the old behaviour with an "other supplier" flag;
  - takes the project from the object code first, then the rule;
  - with no mappings, the result is byte-identical to before (6 baseline digests).
- **Report:**
  - a mapping panel (save, edit, two-step delete);
  - payee / supplier / code columns;
  - a collapsed "before cutover" section driven by the material-ledger cutover date;
  - the reverse direction split before / after cutover;
  - matching Excel sheets.
- **Docs:** the user guide (§4f) and `docs/system-architecture.md` are updated.

## What the review caught

An independent code review found, and proved with a probe on the pure matcher, a real defect. Rules may name several main projects. When the saved object code agreed with one of them, the code narrowed the candidates to that project and demoted the others to "related". Related projects only match within ±3 days.

The result: a UNC recorded against the other main project 6 days away flipped from "Đã ghi sổ" to "Chưa ghi nhận". That breaks the phase-3 rule "a mapping never moves a UNC out of Đã ghi sổ". Worse, in wave 2 that row would have become writable, so the same payment could be written twice.

The real-file check had not caught it. The dev copy has zero description rules, so the agreement branch never ran there. Unit tests used single-main-project rules only.

## Decision

When the code agrees with the rule, matching keeps every main project of the rule, and the code only adds information. Phase 6 takes the single write project from the saved code mapping; that order was already in its plan.

A regression test covers it: a two-main-project rule, a round amount, and a 6-day gap. It is red on the old branch and green on the fix. The adjustment is recorded in the phase-3 file.

The review's other fixes:
- the flag text no longer claims the mapped supplier had no line;
- the confirm card names the whole-book file correctly;
- the payee fixtures use a synthetic supplier;
- the non-owner delete test now deletes a real mapping;
- the size-limit message covers refund/reversal rows.

## Verification

- tsc and eslint are clean.
- Unit tests: 2658 pass. One run had one flaky failure that did not repeat in three more runs.
- Bank integration tests: 31 pass on throwaway Postgres 5436.
- `risk:verify` passes, and the migration rollback works.
- Real file, outside the repo, on a `pg_dump` clone of the dev copy (counts only):
  - every TK 331 UNC lands in exactly one section;
  - no recorded row moves to missing, even with an adversarial mapping of every payee;
  - context load plus matching takes 264 ms;
  - no TCVN3 residue.

## Gaps and next steps

- The client-side mapping panel has not been exercised in a real browser, and full page render time is not measured. Both belong to the phase-4 build and owner acceptance.
- The dev copy has no description rules, so a real-data check of the multi-project case waits for production acceptance.
- Commit, PR and the phase-4 release are waiting on the owner.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
