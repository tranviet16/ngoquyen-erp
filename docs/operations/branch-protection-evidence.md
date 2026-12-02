# Branch protection evidence

## Active policy

The `main` branch requires the PR branch to be up to date and these exact checks:

- `baseline`
- `security-contract`
- `e2e-security`
- `image-build` (added 2026-12-02)

Performance and coverage remain informational. The protection policy was updated on 2026-07-15 by a repository administrator. On 2026-12-02 the owner asked for `image-build` to become required, and it was added to the required contexts. Before that change, `main` once passed CI while the production image failed to build (see `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`).

## Verification procedure

1. Push the workflow revision and open a pull request touching an ACL/API file.
2. Confirm all three checks appear and a deliberately failing security fixture blocks merge.
3. Revert the fixture, confirm the green PR can merge, and link that PR in this document.
4. Any break-glass change requires repository-admin approval and an incident record.

## Verified PR evidence

PR [#1](https://github.com/tranviet16/ngoquyen-erp/pull/1) verified the policy on
2026-07-15. Its security-scoped head SHA `491efe474103de4c70825f1f4d4bbffbff636d24`
passed `baseline`, `security-contract`, and `e2e-security`; performance also
passed as informational. The PR was `CLEAN` and merged after the required checks
completed. The `main` protection API was rechecked the same day and returned
those exact three required contexts.

On 2026-12-02, after `image-build` was added, the protection API returned
`baseline`, `security-contract`, `e2e-security` and `image-build`, with `strict: true`. Before it was
made required, `image-build` passed on PR [#61](https://github.com/tranviet16/ngoquyen-erp/pull/61)
(head `cf87c0b`), which introduced the job. The PR that records this change is the first one gated by
all four checks.
