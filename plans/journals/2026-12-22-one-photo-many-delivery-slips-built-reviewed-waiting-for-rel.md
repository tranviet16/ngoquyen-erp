---
title: "One photo, many delivery slips: built, reviewed, waiting for release"
date: 2026-12-22
summary: All five phases are on the feature branch; the reader switch is its own commit and nothing is released yet.
---

# One photo, many delivery slips: built, reviewed, waiting for release

## What happened

One photo of several delivery slips used to be recorded as a single slip, because the read schema, the confirm card, the review page and the commit payload each held exactly one slip per file. The code for all five phases of the plan is now on the branch `feat/hop-tep-ai-multi-slip-deliveries`: a many-slip read format, a review page with one card per slip, one transaction for the whole photo, and a page after recording that reads each slip's state from the ledger. Nothing has been released.

## What was learned

- **The reading test earned its cost.** Round 1 over seven photos had one quantity read wrongly with no doubt flagged: a "packs x pieces per pack = total" cell gave the wrong figure. One sentence in the prompt fixed it, and round 2 passed all six conditions 21/21. The prompt and schema are now pinned by hash in a test, so a wording change cannot skip that test.
- **A tick must depend on the choice, not only on the sentence.** The "several printed suppliers share one choice" tick was tied to the warning text, which does not name the chosen supplier. Moving both slips to another supplier produced the same text, so the old tick silently covered a choice nobody had checked. It now clears whenever a slip's supplier or project changes.
- **Repair advice has to come from the code that does the work.** The page after recording first guessed why a priced row was not in the ledger, and told people to delete later periods in cases where that could not help (signed periods, opening balance, rows moved to another project). It now asks `monthsToCreate`, the function that opens periods when a row is saved.
- **`router.refresh()` is not safe on a page that holds unsaved edits.** On a failed request it can turn into a full navigation. "Tải lại danh mục" now calls a server action and swaps the data in place. A page left open across a deployment gets its own message, because pressing the button again would never work.

## Decisions

- A statement for one day that fully lists two or more recorded slips raises a warning; one that lists a single slip does not. Accepted gap: a one-day statement recorded first, with its single slips arriving later in separate photos, raises nothing. The guide says so.
- Switching the reader is its own commit, so it can be reverted without touching the page or the ledger code. Results in the old format can still be opened and recorded.
- The browser check ran on a throwaway database with invented slips, because it had to press "record" for real.

## Next steps

- Owner decides on the release. Then: wait until no file is being read, back up, deploy, reload open review tabs, and record one hand-counted photo of two slips first.
- Delete the local reading-test folder once the owner agrees.
- Removing the one-slip prompt is a separate clean-up after the switch has run well.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
