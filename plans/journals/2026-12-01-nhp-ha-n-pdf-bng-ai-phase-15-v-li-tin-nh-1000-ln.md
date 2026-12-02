---
title: "Nhập hóa đơn PDF bằng AI: phase 1–5 và lỗi tiền nhỏ 1000 lần"
date: 2026-12-01
summary: PDF-invoice import implemented and verified with mocked AI; review caught comma-thousands money read 1000x small; live API spike and acceptance still gated on a key and real PDFs
---

# Nhập hóa đơn PDF bằng AI: phase 1–5 và lỗi tiền nhỏ 1000 lần

## What happened

Implemented the five phases of `plans/261201-0228-nhap-hoa-don-pdf-bang-ai` on branch `feat/nhap-hoa-don-pdf-ai` (staged, not committed). The repo is public, so no supplier names, invoice numbers or amounts appear here.

- Schema: table `project_invoice_pdfs` with CHECKs on status, size, key shape and the committed/discarded invariants; a company-wide partial unique on the canonical key (MST, 6-char symbol, number without leading zeros) WHERE committed; `project_invoice_lines.sourcePdfId`. Migration `20261201100000_du_an_hoa_don_pdf` is additive.
- Pure core in `lib/du-an/dt-hd-tt/invoice-pdf/`: Vietnamese number/date parser, canonical key, supplier match by MST, draft built from the stored extraction, checks K1–K20, VAT allocation and adjustment sign.
- AI call: `extract-invoice.ts` is the only SDK import (`@anthropic-ai/sdk@1.9.0`). One streaming request per read with structured output from zod 4, `maxRetries: 0`, server-side refusal fallback, and a `countTokens` gate before it.
- Claims and status changes are compare-and-set through `bypassAudit(updateMany)`; `extraction` is written only while NULL.
- Commit / undo / discard run under the project advisory lock plus `FOR UPDATE` on the PDF row. The first write flips the PDF to committed, so a unique violation happens before any audit row exists. Lines go through the manual path (`lineData`, moved out of the "use server" file) with one shared `now`. A failure after the first write writes a compensating `commit_failed` audit row.
- UI: list + sequential upload panel, review page opened in a new tab. Server actions are dispatched one at a time per client (Next 16 docs), and the app sends `X-Frame-Options: DENY`.
- Ops: optional `ANTHROPIC_API_KEY`; `backup-erp-vietpc.ps1 -UploadsDir` copies the uploads folder add-only and verifies it; deploy runbook, architecture, changelog and user guide updated.

Surprises along the way:

- `.env.test` still points at production 5433. Every integration run passed `DATABASE_URL` explicitly.
- A parallel session (the safeReadBefore audit fix) owned the shared 5435 container and stopped it mid-session. Two sessions doing `truncateAll()` on one DB would corrupt each other, so I started a dedicated tmpfs Postgres on 5436. The new test files refuse any port other than 5435 or 5436.
- `scripts/verify-risk-manifest.ts` only discovers server actions under `app/`. Adding the lib action file to the server-action manifest, as the plan said, would report it as stale. Lib actions are covered by the tracked-lib-action contract test instead.
- `next build` in the OneDrive checkout is unreliable. The build ran in a worktree outside OneDrive with placeholder env. The first attempt failed only because PowerShell 5.1 treats npm's stderr warning as fatal under `$ErrorActionPreference = "Stop"`.
- No API key on the machine, so the spike verified typings only (zod 4 + stream + `fallbacks` + PDF `countTokens`).

## Root cause of the one real bug found in review

An independent read-only reviewer found that an invoice written with comma thousands separators and every amount under 1,000,000 đ (e.g. `275,000`) parsed Vietnamese-style as 275 đồng.

- Money scales linearly, so K6–K9 all passed and the English-reading fallback never triggered.
- The retyped grand total went through the same parser, so K16 passed too. Lines would have been stored 1000× too small.
- Fix: in Vietnamese style, a money token ending in `,ddd` is treated as unreadable, both in the draft builder and in the reviewer's money inputs. All-comma documents now read English-style (with a K20 warning). Mixed documents leave the money cells empty, and K3 forces a retype. Tests cover both.

Other review fixes:

- per-line printed VAT must match amount × rate;
- MST/symbol/number edits need a value-bound K18 confirmation, and the UI supplier match follows the edited MST;
- audit rows for undo, discard and MST save keep their content;
- broader VND currency wording;
- K11 no longer leaks other-project ids;
- `FOR NO KEY UPDATE` on the supplier row;
- the AI-not-called assertion now runs after every test;
- the backup compares file sizes.

## Decision

- Keep identity edits possible but confirmed rather than admin-only. A user with `create` can already type any invoice line by hand, so the supplier lock guards against mistakes, not malice.
- Transient AI errors still consume one of the three reads: the cap is the cost guard.

## Verification

- `tsc` clean.
- `npm test`: 2141 passed.
- Integration on 5436: 35 files / 230 tests before the review fixes; the 4 affected files (37 tests) were re-run after the fixes.
- `risk:verify` green.
- `next build` green after the fixes.
- A 100-line commit takes about 1 s.
- Backup script exercised against the throwaway container: dump, add-only copy, repair of a truncated copy, exit 2 on a missing uploads folder.

## Next steps

- Run the live API spike with a dev key, with a spend limit. If the API rejects stream + structured output + `fallbacks`, every read returns 400 and burns all three attempts. This is a release gate.
- Measure 50/100-line invoices to settle `MAX_LINES` and `MAX_INPUT_TOKENS`.
- Phase 4 manual browser pass.
- Phase 5 acceptance with ≥ 10 real PDFs plus one deliberately faked PDF (hidden text layer), including a comma-thousands invoice under 1M.
- Trial the backup on VIETPC with owner approval, then add `-UploadsDir` to the Task Scheduler job.
- Release per `docs/operations/deploy.md` "Input invoices from PDF".

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
