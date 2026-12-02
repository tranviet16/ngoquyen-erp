# CI quality gates

Phase 2 exposes stable jobs named `baseline`, `security-contract`, and `e2e-security`. The latter two are report-only until Phase 3 P0 contracts are green and Phase 8 has recorded GitHub branch-protection evidence.

`scripts/risk-change-classifier.ts` uses fail-closed routing: API, ACL, audit, authentication, Prisma, permission, payment, import, or an unknown Server Action runs the security lanes. UI-only changes run the baseline lane.

A Server Action is any file named `*action.ts` / `*actions.ts(x)`, and any changed `.ts`/`.tsx` file that declares `"use server"` (module-level or inline), wherever it lives. The classifier reads each changed file from the checkout to find the directive, so `lib/**/*-service.ts` modules select both strict lanes. A file the change deleted has no source to read; removing a manifested action still runs the strict lanes, because `risk:verify` then requires its `test/risk-manifest*` record to be removed too.

The `e2e-security` job runs the whole Playwright suite (`npm run test:e2e`), not only `e2e/security/`. Besides the strict paths above, it also runs, without `security-contract`, when a change touches `e2e/`, `playwright.config.ts`, or the Đối chiếu DT-HĐ-TT screens (`app/(app)/du-an/[id]/dt-hd-tt/`, `components/du-an/dt-hd-tt/`, `lib/du-an/dt-hd-tt/`). Those screens' keyboard, focus and save behaviour is pinned only by their e2e specs, such as `e2e/du-an-hd-tt-edit.spec.ts`.

## Production image build

The `image-build` job builds the production image from `docker/Dockerfile` on every pull request, the way `docker/docker-compose.erp-vietpc.yml` does, and pushes nothing. It passes the same build args as compose (`BETTER_AUTH_URL`, `NEXT_PUBLIC_BETTER_AUTH_URL`, `TRUSTED_ORIGINS`) with placeholder values, and placeholder `database_url` / `better_auth_secret` build secrets that nothing connects to. Without those build args, page-data collection fails env validation.

It exists because on 2026-12-02 `main` passed CI but the release image failed `next build`. `next build` type-checks every file `tsconfig` includes, and `.dockerignore` had left a new `test/risk-manifest-*` file out of the build context. This job builds from the same `.dockerignore`-filtered context, so it fails on that kind of change before merge.

It runs on every pull request rather than behind path filters. Most pull requests run `next build` nowhere else: `e2e-security` builds only when the classifier selects it, and CI has no separate type-check step. Any application file can break `next build`, so a filter on the Docker files would miss a type error in a UI-only change. It runs in parallel with `baseline` and finishes first: its first run, with no cache, took about three minutes. Rerun on `a3df9e8` (before the `.dockerignore` fix), it failed in the same time with the release's error, `Cannot find module './risk-manifest-lib-server-actions'`.

Pushes to `main` also run it and write the GitHub Actions layer cache (scope `erp-image`). Pull request runs read that cache and never write it, so a pull request that leaves `package.json`, `package-lock.json`, `prisma/` and `prisma.config.ts` unchanged reuses the cached `npm ci` layer. `next build` itself reruns on every change.

`image-build` is not a required check. Making it one is a branch-protection change on `main` for the owner to decide: add `image-build` to the required contexts and record it in `branch-protection-evidence.md`. Until then, treat a red `image-build` as blocking the merge.

## Informational lanes

Performance and coverage stay informational. Load tests are never triggered by pull requests.
