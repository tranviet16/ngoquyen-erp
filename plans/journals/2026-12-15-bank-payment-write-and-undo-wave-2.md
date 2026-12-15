---
title: Bank payment write and undo (wave 2)
date: 2026-12-15
summary: "Batch write of missing supplier UNCs into the material ledger with preview, locks, links and undo; review caught a double-write path on key drift"
---

# Bank payment write and undo (wave 2)

﻿## What happened

Wave 2 of the bank payment plan (phases 5–6) is implemented on branch `feat/hop-tep-ai-ghi-so-tu-ngan-hang`, uncommitted.
The AI owner can now write missing UNC payments to suppliers into the material supplier ledger, in batches of at most
25 rows, and undo a batch.

- Stable per-UNC key independent of the file; additive migration with a batch table and a link table (partial unique
  index on live links). The reconcile report treats a linked UNC as recorded ("lô #N") while the ledger row still
  matches its snapshot, and flags edited rows.
- Server-computed write plan: per-line hard blocks, grouped warnings that must be acknowledged, signed periods that
  must be overridden and are refrozen, and a sha256 token. Commit rebuilds the plan, compares token, acknowledgements
  and overrides as exact sets, then writes under supplier advisory locks in one transaction. A failed batch leaves no
  rows and one compensating `write_rolled_back` audit row.
- Undo by batch id, also after the source file is discarded: row lock on the batch, supplier locks, plan rebuilt in
  the transaction, soft delete or link release, refreeze.
- UI: tick column, sticky bar, preview, batch list on the report and on `/hop-tep-ai`, discard warning.

## Key event

The independent review found a double-write path, which a probe confirmed. The duplicate-amount block exempted every
ledger row written from the bank, including rows written for UNCs that are not in the file being written. If a UNC's
key drifts (the accountant edits the description between exports), a round-amount UNC with an unknown project is not
matched, shows as missing with a tick box, and the block that should catch it was switched off. The fix exempts only
rows linked to UNCs of this file. The new integration case was red on the old code and is green now. The review also
led to keying both previews by token (stale ticks could cover lines never seen), counting approved or paid rows as
edited on undo, releasing dead links after the batch row exists, and a guide correction (a date edit keeps the link,
as the plan specifies).

## Measurements (dev-copy clone, counts only)

- Real file: every UNC has a distinct key.
- At the real cutover, every writable line was writable and none was blocked.
- With a wider cutover, most blocks were round amounts that the matcher cannot pair without rules or code mappings,
  and the ERP row existed: the hard block is doing its job.
- Supplier lock held about 0.8 s for 25 rows; a concurrent manual write waited and finished without timeout.
- Rolling back the migration left the ledger untouched; reapplying worked.

## Verification

tsc, eslint, unit (one risk-manifest failure only because the new action file is untracked; a verifier including
untracked files passes), bank integration tests, the full integration suite on a throwaway Postgres, and `next build`
outside OneDrive.

## Next steps

- Gaps: the tick, preview, write and undo UI was not exercised in a real browser.
- Commit and PR on the owner's go-ahead.
- Phase 4 (wave-1 release) and phase 7 (wave-2 release: production backup, migration, owner walkthrough) stay with
  the owner.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
