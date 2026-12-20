# M4a — Frontend foundation and live portfolio

November 30, 2026. Branch: `feat/frontend-integration`. Reviewed M3b base: `911673d6a2a10a69764a51cf324fe8216f56321f`.

## Implementation and scope

Resumed the existing working tree and retained the approved portfolio design. M4a connects the React portfolio to the existing PostgreSQL-backed Express API. Funding Decisions, Evidence and Decision History have explicit unavailable placeholders; their workflows remain deferred. No financial algorithms, API contracts, migrations, historical reports or infrastructure were changed. No commits or pushes were made.

The read-only V5 sandbox was inspected, including its source, styles, package configuration and relevant Untitled UI components. HEAD and `design-v5` both resolve to `2ca83513279950a44491d2d14b907c89b3bfdda0`; its working tree remained clean. The implementation selectively retains the forest/off-white palette, sidebar, cards, compact tables, spacing and tabular figures. Native accessible controls implement these patterns without copying the sandbox's dependency tree, mock engine, financial amounts or simulated workflows.

## Files and dependency decisions

- `apps/web/src/main.tsx`, `App.tsx` and `funding-guard.css`: browser startup, navigation shell and approved visual treatment.
- `apps/web/src/api/`: typed GET client and runtime response validation.
- `apps/web/src/portfolio/`: portfolio rendering, request lifecycle and presentation formatting.
- `apps/web/src/index.ts`: import-safe workspace exports; importing the workspace does not start the browser application.
- `apps/web/test/`: API, state, rendering and formatting regressions, with synthetic test fixtures.
- `apps/web/index.html`, `vite.config.ts`, `package.json` and root lockfile: React entry, loopback proxy and local workspace references.
- `AGENTS.md`, `README.md`, `docs/REQUIREMENTS.md`, `docs/IMPLEMENTATION.md`, `docs/ARCHITECTURE.md` and this report: active authorization, integration contracts and verification.

The manifest and lockfile add only existing local `@funding-guard/contracts` and `@funding-guard/domain` workspaces at `0.0.0`. No external resolved package entries or versions changed, and no dependencies were installed. Production frontend imports from these workspaces are type-only; the domain evaluator is used only by test fixtures. Existing React, Vite and Vitest dependencies suffice. The approved Prisma/Effect remediation remains intact.

## API and state integrity

The client requests relative `GET /api/portfolio` with same-origin credentials, JSON acceptance and `cache: no-store`. Vite binds to loopback port 5173 and proxies `/api` to loopback port 3001. There are no frontend database credentials or permissive CORS changes.

Response validation checks the transport structure, USD values, safe integers, dates, nested results, revision IDs and matching snapshot/evaluation identity. It does not duplicate financial calculations. The UI renders authoritative totals, per-account funding positions, reserves, obligation shortfalls, reserve deficiencies, capacities, eligibility, exposure and uncertainty. A valid transport containing an invalid evaluation renders an explicit blocked assessment, not financial cards. Malformed responses produce a safe error.

Loading and refresh clear prior data. Each request has an AbortController and generation number: late successes and failures cannot overwrite newer state even if cancellation is ignored. A 15-second timeout exposes a retryable error. Unmount cancels the request and clears its timer. HTTP error codes and correlation IDs are retained safely; network and malformed-response errors never expose raw exception bodies. Retry performs a new request without fallback amounts. The displayed snapshot is loaded data, not a claim of continuous freshness.

USD formatting uses integer/BigInt quotient and remainder, including safe-integer boundary values. Dates are formatted in UTC. Presentation-only labels map synthetic accounts A/B/C to Kitchen/Bathroom/Office; own-property checks and explicit unknown-ID fallbacks prevent inherited property names from becoming labels. Expected receipts appear separately and never increase settled cash. Current obligation revision IDs remain visible.

The history pagination correction is recorded in active README/architecture documentation: `{ items, next }`, where `next` is `{ beforeAt, beforeId } | null`. Historical M3b wording remains unchanged.

## Live integration verification

Reused the existing Express and Vite services and healthy isolated PostgreSQL container on port 15433. No reset, reseed, new database service or infrastructure was needed.

A read-only verification compared direct Express and Vite-proxied portfolio JSON for equality, then compared returned account balances and obligation amounts/current revision IDs with PostgreSQL queries. All six main-fixture assertions passed at snapshot version 1:

| Value                                        | Verified amount |
| -------------------------------------------- | --------------: |
| Settled cash                                 |      $23,000.00 |
| Included obligations                         |      $21,000.00 |
| Kitchen raw surplus                          |       $4,000.00 |
| Bathroom funding gap                         |       $4,000.00 |
| Office raw surplus                           |       $2,000.00 |
| Expected Kitchen receipt, separate from cash |      $15,000.00 |

The browser rendered these real API values. Portfolio totals do not net away account-specific gaps: $23,000 settled against $21,000 obligations can still leave Bathroom short by $4,000. Transfer eligibility and capacity remain backend decisions.

The first live verification attempt returned HTTP 503 before assertions ran. After checking the existing container was healthy, the same read-only verification passed without resetting data or provisioning resources. This transient failure is recorded rather than counted as a successful run.

## Accessibility and responsive verification

The interface uses native buttons, semantic headings, table captions and row/column headers, labelled scroll regions, a skip link, visible focus and textual risk indicators. Browser checks at viewport widths 343 and 531 pixels found document scroll width equal to viewport width. Keyboard Tab from Refresh reached the labelled reserves table region with a visible solid focus outline. Wide tables scroll within their regions.

The owner independently visually verified the portfolio. Agent desktop-browser verification was limited: Chrome attachment was unavailable under the current app/network policy, and native Codex app access was denied. No desktop automation pass or automated accessibility audit is claimed. Focused server-rendering and state tests use existing dependencies; they are not a substitute for a complete browser accessibility audit.

## Validation

Executed successfully on November 30, 2026. Logs for the full check and database suite are retained locally under ignored `.cache/m4a`.

| Command                                                       | Actual result                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                               | Passed: lint, formatting, strict type checks, 378/378 tests in 15 files, backend and frontend production builds |
| `npm run check:database` with the explicit isolated URL below | Passed: schema validation/generation and 76/76 PostgreSQL tests in 2 files                                      |
| `npm run smoke:api`                                           | Passed: compiled backend liveness and graceful shutdown                                                         |
| `npm test -- apps/web/test`                                   | Passed: 46/46 focused frontend tests                                                                            |
| `npm audit --audit-level=high`                                | Passed: zero vulnerabilities                                                                                    |
| `npm audit --omit=dev --audit-level=high`                     | Passed: zero vulnerabilities                                                                                    |
| `git diff --check`                                            | Passed                                                                                                          |

The standard count is the preserved 332-test baseline plus 46 frontend tests. Coverage includes malformed and unsuccessful responses, correlation IDs, invalid/empty assessments, authoritative server amounts, receipt separation, shortfall/reserve distinction, retries, cancellation, stale successes/failures, timeout cleanup and exact formatting. The database suite retains the existing transaction, evidence, idempotency and concurrency regressions. npm emitted its pre-existing unknown `python` configuration warning; it did not fail validation.

An earlier full-check attempt found that exporting the browser `main.tsx` violated the root import-safe workspace boundary/typecheck. The workspace now exports `index.ts`; browser startup remains exclusively in the HTML entry. Existing foundation tests were preserved. An initial empty-state test incorrectly assumed an empty financial snapshot was valid; it was corrected to exercise the existing domain-invalid empty branch without changing domain behavior.

## Local launch and remaining limitations

From the repository root, with the existing migrated synthetic database:

```sh
npm run build:api
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test PORT=3001 npm run start --workspace @funding-guard/api
```

In a second terminal:

```sh
npm run dev --workspace @funding-guard/web
```

Open `http://127.0.0.1:5173`. Reuse already-running services rather than starting duplicates. For database verification:

```sh
DATABASE_TEST_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run check:database
```

Missing `DATABASE_TEST_URL` still fails explicitly; it is never silently substituted or skipped. Database tests use disposable isolated schemas, not a reset of the API's fixture. Fresh environment migration/seed instructions are in README; do not reseed modified data to work around a refusal.

The prototype remains local, unauthenticated and synthetic. There is no polling/subscription, financial fallback, actual money movement or reservation. Response validation protects the UI boundary but does not recompute financial integrity. Full component-event browser automation and a comprehensive assistive-technology audit remain limitations. M4b/M4c must integrate decision, evidence and history workflows with existing freshness, idempotency and material-evidence contracts; M5 extraction remains separately gated. Production static serving, authenticated access and deployment require later authorization. Existing local services are left available for owner review.

Stop at M4a for independent review.
