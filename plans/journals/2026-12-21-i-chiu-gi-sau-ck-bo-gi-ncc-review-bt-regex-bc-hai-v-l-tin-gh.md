---
title: "Đối chiếu giá sau CK báo giá NCC: review bắt regex bậc hai và lỗ tin ghi chú sửa"
date: 2026-12-21
summary: "Exact per-line quote check shipped locally; review fixes: 400-char note cap, edited-row trust check, 6-decimal qty, total sums printed amounts"
---

# Đối chiếu giá sau CK báo giá NCC: review bắt regex bậc hai và lỗ tin ghi chú sửa

## What happened

Implemented the three-phase plan `plans/261221-0932-hop-tep-ai-quote-net-price-verify` (uncommitted, branch main):

- `lib/hop-tep-ai/price-quote-verify.ts`: exact BigInt check of SL × ĐG × (1 − CK) against the printed amount, within max(1 đồng, SL × 0,5). Status ladder: Khớp, Khớp ĐG, Không đối chiếu được, Lệch.
- Review page: a "Giá sau CK (như in)" column and status. A Lệch line stays blank and blocks saving until the reviewer picks "Theo ĐG × CK" or "Theo thành tiền in ÷ SL".
- The total comparison became a status line. When a quote says "đã gồm VAT" without a rate, a banner asks for one and offers the rate from the supplier's latest AI-box quote.
- Tệp #11 (18 real lines) now matches 18/18, and its prices equal the hand-computed values at VAT 8 %.

An independent review found two real problems in the VAT-suggestion source:

1. **Quadratic regex on staff-writable notes.** `NOTE_TAIL` has two greedy `.+` groups. A hand-typed note of about 200 KB took about 3 s to parse, and it would run on every review page load for that supplier, blocking the Node event loop.
2. **Edited-note trust gap.** Someone with vat-tu-ncc edit rights could rewrite the note on a real AI row, for example to VAT 0 % with a printed price equal to the stored price. That passed the price-consistency check and still produced the one-click button.

It also found smaller issues:
- A quantity with more than 3 decimals lost its warning and auto-filled the price, a regression from HEAD.
- The total summed computed amounts for lines that matched through the "Thành tiền" column, so it could report a difference while every line showed Khớp.
- `preVatUnitPrice` threw on a NaN VAT rate.
- The changelog wording was wrong.

## Decision

- **Note length:** `quoteNoteVat` returns null for notes over 400 characters. Notes written by `quoteNote` stay under about 250, because the printed name is capped at 150.
- **Trust check:** a source row counts as untrusted when `updatedAt` differs from `createdAt`. The column is `@default(now())`, not `@updatedAt`, but every update path sets `updatedAt` explicitly: `updatePriceQuote`, the date move and auto-sync. Integration confirmed that a fresh commit leaves both timestamps equal. A date move now also loses the button, which is accepted as safe. Option (b), rebuilding the note from the extraction, was not needed.
- **Quantity decimals:** the check accepts up to 6 decimals, which matches the 10^6 scale exactly. The quote-document line still stores 3.
- **Total:** lines matched through the "Thành tiền" column add their printed amount. The "chưa so được" list names at most 10 lines.
- **Skipped:** memoizing the per-row check. 300 Lệch rows take about 84 ms per keystroke, and real quotes have a few dozen lines.

## Verification

- Unit tests: 1005 pass across `lib/hop-tep-ai` and `test/unit`.
- `tsc` and eslint on the changed files are clean.
- The price-quote integration file passes 14/14 on a throwaway Postgres (tmpfs, fsync off). On Docker Desktop's disk, TRUNCATE took 27 s and caused hook timeouts.
- Manual UI check on a throwaway database: the button shows for an untouched source row and text only after its `updatedAt` is bumped.

## Next steps

- The owner decides whether to commit and open the PR. All three phases go in one PR.
- CI must run `npm run test:integration`.
- Deploy only when no quote-review tab is open, or reload open tabs before Ghi.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
